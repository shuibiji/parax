/**
 * @fileoverview `parax doctor` must diagnose the installed npm-managed runtime from the
 * filesystem without changing it.
 *
 * Tier: gate. Cost: free. Method: real `npm pack` + inert npm install + production
 * setup/doctor subprocesses in an isolated HOME. Faults are injected into the installed
 * runtime, canonical copies, host links, generated metadata, ownership marker, and settings.
 */
import {afterAll, beforeAll, describe, expect, test} from "bun:test";
import {
    existsSync,
    lstatSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    readlinkSync,
    readdirSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {chromium} from "playwright";
import {PACK_INSTALL_TIMEOUT_MS} from "./helpers/fixture-dirs.ts";
import {lifecycleEnvironment, type LifecycleEnvironment} from "./helpers/lifecycle-isolation.ts";

const ROOT = join(import.meta.dir, "..");
const OWNED_HOOK_SOURCE = "parax-npm-setup";
const BROWSER_EXECUTABLE = process.env.PARAX_BROWSER_EXECUTABLE_PATH
    ?? Bun.which("google-chrome")
    ?? Bun.which("chromium")
    ?? Bun.which("chromium-browser")
    ?? chromium.executablePath();
type Result = {exitCode: number; stdout: string; stderr: string};
type Fixture = {
    root: string;
    home: string;
    configDir: string;
    cwd: string;
    env: LifecycleEnvironment;
};
type HookEntry = {_parax_source?: string; [key: string]: unknown};
type Settings = {hooks?: Record<string, HookEntry[]>; [key: string]: unknown};

let sandbox = "";
let installRoot = "";
let installedCli = "";
let packageVersion = "";
let baseEnv: LifecycleEnvironment;
let packResult: Result = {exitCode: -1, stdout: "", stderr: "pack did not run"};
let installResult: Result = {exitCode: -1, stdout: "", stderr: "install did not run"};
let inertInstallArtifacts: string[] = [];
let installedPackageScripts: Record<string, unknown> = {};
let beforeHead = "";
let beforeRefs = "";
let beforeStatus = "";

function run(
    command: string[],
    cwd: string,
    env: Record<string, string> = {},
): Result {
    const child = Bun.spawnSync(command, {
        cwd,
        env: {...process.env, ...env},
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
    });
    return {
        exitCode: child.exitCode,
        stdout: child.stdout.toString(),
        stderr: child.stderr.toString(),
    };
}

function git(...args: string[]): string {
    const result = run(["git", ...args], ROOT, baseEnv);
    if (result.exitCode !== 0) {
        throw new Error(`git ${args.join(" ")} failed: ${result.stderr}`);
    }
    return result.stdout;
}

function fixture(name: string): Fixture {
    const root = join(sandbox, name);
    const home = join(root, "home");
    const configDir = join(home, ".claude");
    const cwd = join(root, "cwd");
    for (const dir of [home, configDir, cwd]) {
        mkdirSync(dir, {recursive: true});
    }
    const env = lifecycleEnvironment(root, {
        HOME: home,
        CLAUDE_CONFIG_DIR: configDir,
        PARAX_STATE_ROOT: join(root, "parax-state"),
        TMPDIR: join(root, "t"),
        PARAX_BROWSER_EXECUTABLE_PATH: BROWSER_EXECUTABLE,
    });
    return {root, home, configDir, cwd, env};
}

function isolatedEnv(value: Fixture): LifecycleEnvironment {
    return value.env;
}

function parax(value: Fixture, ...args: string[]): Result {
    return run([installedCli, ...args], value.cwd, isolatedEnv(value));
}

function setup(value: Fixture, host: "claude" | "codex" | "both"): Result {
    return parax(value, "setup", "--host", host, "--quiet");
}

function snapshotTree(root: string): string[] {
    if (!existsSync(root)) {
        return [];
    }
    const rows: string[] = [];
    const visit = (path: string, relative: string): void => {
        const stat = lstatSync(path);
        if (stat.isSymbolicLink()) {
            rows.push(`link ${relative} -> ${readlinkSync(path)}`);
            return;
        }
        if (stat.isDirectory()) {
            rows.push(`dir ${relative}`);
            for (const entry of readdirSync(path).sort()) {
                visit(join(path, entry), relative ? join(relative, entry) : entry);
            }
            return;
        }
        rows.push(`file ${relative}\n${readFileSync(path, "utf8")}`);
    };
    visit(root, "");
    return rows;
}

function doctorWithoutWrites(value: Fixture): Result {
    const before = snapshotTree(value.root);
    const result = parax(value, "doctor");
    expect(snapshotTree(value.root), "doctor changed the installation it inspected")
        .toEqual(before);
    return result;
}

function output(result: Result): string {
    return `${result.stdout}\n${result.stderr}`;
}

beforeAll(() => {
    sandbox = mkdtempSync(join(tmpdir(), "parax-npm-doctor-"));
    installRoot = join(sandbox, "npm-prefix");
    const packDir = join(sandbox, "pack");
    const installCwd = join(sandbox, "install-cwd");
    baseEnv = lifecycleEnvironment(sandbox, {
        HOME: join(sandbox, "pack-home"),
        PARAX_STATE_ROOT: join(sandbox, "pack-state"),
        npm_config_prefix: installRoot,
        PARAX_BROWSER_EXECUTABLE_PATH: BROWSER_EXECUTABLE,
    });
    for (const dir of [installRoot, packDir, installCwd]) {
        mkdirSync(dir, {recursive: true});
    }

    packageVersion = (JSON.parse(
        readFileSync(join(ROOT, "package.json"), "utf8"),
    ) as {version: string}).version;
    beforeHead = git("rev-parse", "HEAD");
    beforeRefs = git("for-each-ref", "--format=%(refname):%(objectname)", "refs/heads");
    beforeStatus = git("status", "--porcelain=v1");

    const env = baseEnv;
    packResult = run(
        ["npm", "pack", "--json", "--pack-destination", packDir],
        ROOT,
        env,
    );
    if (packResult.exitCode !== 0) {
        return;
    }
    const filename = (JSON.parse(packResult.stdout) as Array<{filename: string}>)[0]!.filename;
    installResult = run([
        "npm", "install", "--prefix", installRoot, "--no-audit", "--no-fund",
        "--ignore-scripts", join(packDir, filename),
    ], installCwd, env);
    inertInstallArtifacts = [
        ".parax",
        ".claude/settings.json",
        ".claude/skills",
        ".codex/skills",
    ].filter((entry) => existsSync(join(env.HOME, entry)));
    if (installResult.exitCode === 0) {
        const installedMetadata = JSON.parse(readFileSync(
            join(installRoot, "node_modules", "parax-skills", "package.json"),
            "utf8",
        )) as {scripts?: Record<string, unknown>};
        installedPackageScripts = installedMetadata.scripts ?? {};
    }
    installedCli = join(installRoot, "node_modules", ".bin", "parax");
}, PACK_INSTALL_TIMEOUT_MS);

afterAll(() => {
    try {
        expect(git("rev-parse", "HEAD")).toBe(beforeHead);
        expect(git("for-each-ref", "--format=%(refname):%(objectname)", "refs/heads"))
            .toBe(beforeRefs);
        expect(git("status", "--porcelain=v1")).toBe(beforeStatus);
    } finally {
        if (sandbox) {
            rmSync(sandbox, {recursive: true, force: true});
        }
    }
});

describe("npm packaged parax doctor", () => {
    test("the real package installs inertly and doctor reports a clean not-installed state", () => {
        expect(packResult.exitCode, packResult.stderr).toBe(0);
        expect(installResult.exitCode, output(installResult)).toBe(0);
        expect(installedPackageScripts).not.toHaveProperty("postinstall");
        expect(inertInstallArtifacts).toEqual([]);
        const value = fixture("not-installed");

        const result = doctorWithoutWrites(value);

        expect(result.exitCode, output(result)).toBe(0);
        expect(result.stdout).toContain(`parax-skills ${packageVersion}`);
        expect(result.stdout).toContain("Installed hosts: none");
        expect(result.stdout).toContain("NOT INSTALLED");
        expect(result.stdout).toContain("parax setup --host");
    });

    test("reports a healthy Claude installation with version, assets, skills, and hooks", () => {
        const value = fixture("healthy-claude");
        const installed = setup(value, "claude");
        expect(installed.exitCode, output(installed)).toBe(0);

        const result = doctorWithoutWrites(value);

        expect(result.exitCode, output(result)).toBe(0);
        expect(result.stdout).toContain("Installed hosts: claude");
        expect(result.stdout).toContain(`Claude Code runtime ${packageVersion}`);
        expect(result.stdout).toContain("runtime assets 15/15");
        expect(result.stdout).toContain("Claude Code plugin parax@skills-dir");
        expect(result.stdout).toContain("legacy flat skill registrations absent");
        expect(result.stdout).toContain("skills 28/28");
        expect(result.stdout).toContain("plugin hooks 4/4");
        expect(result.stdout).toContain("settings hook copy absent");
        expect(result.stdout).toContain("HEALTHY");
    });

    test("reports a healthy Codex installation and checks generated metadata", () => {
        const value = fixture("healthy-codex");
        const installed = setup(value, "codex");
        expect(installed.exitCode, output(installed)).toBe(0);

        const result = doctorWithoutWrites(value);

        expect(result.exitCode, output(result)).toBe(0);
        expect(result.stdout).toContain("Installed hosts: codex");
        expect(result.stdout).toContain(`OpenAI Codex CLI runtime ${packageVersion}`);
        expect(result.stdout).toContain("runtime assets 13/13");
        expect(result.stdout).toContain("Codex marketplace parax-local");
        expect(result.stdout).toContain("Codex plugin parax@parax-local (enabled)");
        expect(result.stdout).toContain(`Codex plugin cache ${packageVersion}`);
        expect(result.stdout).toContain("legacy flat skill registrations absent");
        expect(result.stdout).toContain("skills 24/24");
        expect(result.stdout).toContain("generated artifacts 24/24");
        expect(result.stdout).toContain("HEALTHY");
    });

    test("reports both selected hosts as one healthy installation", () => {
        const value = fixture("healthy-both");
        const installed = setup(value, "both");
        expect(installed.exitCode, output(installed)).toBe(0);

        const result = doctorWithoutWrites(value);

        expect(result.exitCode, output(result)).toBe(0);
        expect(result.stdout).toContain("Installed hosts: claude, codex");
        expect(result.stdout).toContain("Claude Code runtime");
        expect(result.stdout).toContain("OpenAI Codex CLI runtime");
        expect(result.stdout).toContain("HEALTHY");
    });

    test("finds stale version, missing assets, canonical files, metadata, links, and hooks", () => {
        const value = fixture("repairable-damage");
        const installed = setup(value, "both");
        expect(installed.exitCode, output(installed)).toBe(0);

        const claudeRuntime = join(value.home, ".parax", "runtime");
        const codexRuntime = join(value.home, ".codex", "skills", "parax");
        const markerPath = join(claudeRuntime, ".parax-owned.json");
        const marker = JSON.parse(readFileSync(markerPath, "utf8")) as Record<string, unknown>;
        marker.version = "0.0.0.0";
        writeFileSync(markerPath, JSON.stringify(marker, null, 2) + "\n");
        rmSync(join(claudeRuntime, "bin"), {recursive: true, force: true});
        rmSync(join(claudeRuntime, "assets", "pretext", "pretext.js"), {force: true});
        rmSync(join(claudeRuntime, "package.json"), {force: true});
        rmSync(join(claudeRuntime, "node_modules", "playwright-core"), {recursive: true, force: true});
        rmSync(
            join(claudeRuntime, "claude-plugin", "skills", "plan", "SKILL.md"),
            {force: true},
        );
        writeFileSync(
            join(claudeRuntime, "claude-plugin", ".claude-plugin", "plugin.json"),
            '{"name":"parax","hooks":{}}\n',
        );
        const codexPlugin = join(
            codexRuntime,
            "codex-marketplace",
            "plugins",
            "parax",
        );
        const codexCache = join(
            value.env.CODEX_HOME,
            "plugins",
            "cache",
            "parax-local",
            "parax",
            packageVersion,
        );
        rmSync(join(codexPlugin, "skills", "review", "agents", "openai.yaml"), {force: true});
        rmSync(join(codexCache, ".codex-plugin", "plugin.json"), {force: true});
        symlinkSync(
            join(codexRuntime, "codex-skills", "parax-plan"),
            join(value.env.CODEX_HOME, "skills", "parax-plan"),
        );

        symlinkSync(
            join(claudeRuntime, "claude-skills", "parax-plan"),
            join(value.configDir, "skills", "parax-plan"),
        );

        const pluginHooksPath = join(
            claudeRuntime,
            "claude-plugin",
            "hooks",
            "hooks.json",
        );
        const pluginHooks = JSON.parse(readFileSync(pluginHooksPath, "utf8")) as {
            hooks: Record<string, HookEntry[]>;
        };
        pluginHooks.hooks.PreToolUse?.shift();
        writeFileSync(pluginHooksPath, JSON.stringify(pluginHooks, null, 2) + "\n");

        const settingsPath = join(value.configDir, "settings.json");
        const settings = existsSync(settingsPath)
            ? JSON.parse(readFileSync(settingsPath, "utf8")) as Settings
            : {};
        settings.hooks = settings.hooks ?? {};
        settings.hooks.PreToolUse = [
            ...(settings.hooks.PreToolUse ?? []),
            {_parax_source: OWNED_HOOK_SOURCE},
        ];
        writeFileSync(settingsPath, JSON.stringify(settings, null, 2) + "\n");

        const result = doctorWithoutWrites(value);
        const text = output(result);

        expect(result.exitCode).toBe(1);
        expect(text).toContain("version 0.0.0.0");
        expect(text).toContain("runtime asset missing: bin");
        expect(text).toContain("runtime asset missing: assets/pretext/pretext.js");
        expect(text).toContain("runtime asset missing: package.json");
        expect(text).toContain("runtime asset missing: node_modules/playwright-core/package.json");
        expect(text).toContain("canonical skill missing: plan/SKILL.md");
        expect(text).toContain("plugin manifest is missing, stale, or declares duplicate hooks");
        expect(text).toContain("legacy flat skill registration remains: parax-plan");
        expect(text).toContain("generated artifact missing: review/agents/openai.yaml");
        expect(text).toContain("Codex plugin cache manifest is missing or stale");
        expect(text).toContain("Codex plugin cache differs from source");
        expect(text).toContain("plugin hook missing or stale");
        expect(text).toContain("settings contain 1 legacy ParaX hooks");
        expect(text).toContain("Repair: parax setup --repair");
        expect(text).toContain("UNHEALTHY");
    });

    test("reports a legacy ownership marker as repairable instead of healthy", () => {
        const value = fixture("legacy-marker");
        const installed = setup(value, "claude");
        expect(installed.exitCode, output(installed)).toBe(0);
        writeFileSync(
            join(value.home, ".parax", "runtime", ".parax-owned.json"),
            '{"package":"parax-skills"}\n',
        );

        const result = doctorWithoutWrites(value);

        expect(result.exitCode).toBe(1);
        expect(output(result)).toContain("ownership marker missing version or host");
        expect(output(result)).toContain("Repair: parax setup --repair");
    });

    test("fails closed on an invalid marker instead of claiming a copied runtime is owned", () => {
        const value = fixture("invalid-marker");
        const installed = setup(value, "claude");
        expect(installed.exitCode, output(installed)).toBe(0);
        writeFileSync(
            join(value.home, ".parax", "runtime", ".parax-owned.json"),
            "not json\n",
        );

        const result = doctorWithoutWrites(value);

        expect(result.exitCode).toBe(1);
        expect(output(result)).toContain("unverified Claude Code runtime");
        expect(output(result)).toContain("ownership marker is invalid");
        expect(output(result)).not.toContain("Repair: parax setup --repair");
    });

    test("reports remnants as partial after an owned runtime disappears", () => {
        const value = fixture("partial-claude");
        const installed = setup(value, "claude");
        expect(installed.exitCode, output(installed)).toBe(0);
        rmSync(join(value.home, ".parax", "runtime"), {recursive: true, force: true});

        const result = doctorWithoutWrites(value);

        expect(result.exitCode).toBe(1);
        expect(output(result)).toContain("partial Claude Code installation");
        expect(output(result)).toContain("skill links remain without an owned runtime");
    });

    test("reports unreadable Claude settings for an installed Claude host", () => {
        const value = fixture("invalid-settings");
        const installed = setup(value, "claude");
        expect(installed.exitCode, output(installed)).toBe(0);
        writeFileSync(join(value.configDir, "settings.json"), "not json\n");

        const result = doctorWithoutWrites(value);

        expect(result.exitCode).toBe(1);
        expect(output(result)).toContain("Claude settings are invalid JSON");
        expect(output(result)).toContain("plugin hooks 4/4");
    });

    test("ignores foreign same-prefix siblings but reports exact-name and runtime conflicts", () => {
        const sibling = fixture("foreign-sibling");
        mkdirSync(join(sibling.configDir, "skills", "parax-private"), {recursive: true});
        writeFileSync(
            join(sibling.configDir, "skills", "parax-private", "SKILL.md"),
            "---\nname: parax-private\n---\n",
        );
        const siblingResult = doctorWithoutWrites(sibling);
        expect(siblingResult.exitCode, output(siblingResult)).toBe(0);
        expect(output(siblingResult)).toContain("NOT INSTALLED");
        expect(output(siblingResult)).not.toContain("foreign skill conflict");

        const conflict = fixture("foreign-conflict");
        mkdirSync(join(conflict.configDir, "skills", "parax-plan"), {recursive: true});
        writeFileSync(
            join(conflict.configDir, "skills", "parax-plan", "SKILL.md"),
            "---\nname: parax-plan\n---\nforeign\n",
        );
        mkdirSync(join(conflict.home, ".parax", "runtime"), {recursive: true});
        writeFileSync(join(conflict.home, ".parax", "runtime", "foreign.txt"), "foreign\n");

        const conflictResult = doctorWithoutWrites(conflict);

        expect(conflictResult.exitCode).toBe(1);
        expect(output(conflictResult)).toContain("unverified Claude Code runtime");
        expect(output(conflictResult)).toContain("foreign skill conflict: parax-plan");
        expect(output(conflictResult)).not.toContain("Repair: parax setup --repair");
    });
});
