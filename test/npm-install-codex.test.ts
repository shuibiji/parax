/**
 * @fileoverview inert npm tarball installation followed by explicit Codex setup installs only
 * the generated Codex skills plus their runtime root.
 *
 * Tier: gate. Cost: free. Method: real `npm pack` + inert npm install + installed
 * production CLI subprocess + symlink/artifact inspection. This mirrors the reference setup's explicit
 * host-selection path without copying hosts parax does not support.
 */
import {afterAll, beforeAll, describe, expect, test} from "bun:test";
import {
    appendFileSync,
    existsSync,
    lstatSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    readdirSync,
    realpathSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {chromium} from "playwright";
import {
    codexPluginPaths,
    pluginTreesMatch,
    setCodexPluginEnabled,
} from "../lib/codex-plugin.ts";
import {PACK_INSTALL_TIMEOUT_MS} from "./helpers/fixture-dirs.ts";
import {lifecycleEnvironment, type LifecycleEnvironment} from "./helpers/lifecycle-isolation.ts";

const ROOT = join(import.meta.dir, "..");
const PACKAGE_VERSION = (JSON.parse(
    readFileSync(join(ROOT, "package.json"), "utf8"),
) as {version: string}).version;
const BROWSER_EXECUTABLE = process.env.PARAX_BROWSER_EXECUTABLE_PATH
    ?? Bun.which("google-chrome")
    ?? Bun.which("chromium")
    ?? Bun.which("chromium-browser")
    ?? chromium.executablePath();
type RunResult = {exitCode: number; stdout: string; stderr: string};

let sandbox = "";
let home = "";
let configDir = "";
let installRoot = "";
let env: LifecycleEnvironment;
let installedPackage = "";
let installResult: RunResult;
let setupResult: RunResult = {exitCode: -1, stdout: "", stderr: "setup did not run"};
let repairResult: RunResult = {exitCode: -1, stdout: "", stderr: "repair did not run"};
let repairDoctorResult: RunResult = {exitCode: -1, stdout: "", stderr: "doctor did not run"};
let initialPluginEnabled: boolean | null = null;
let repairedPluginEnabled: boolean | null = null;
let cacheRepaired = false;
let beforeHead = "";
let afterHead = "";
let beforeRefs = "";
let afterRefs = "";
let beforeStatus = "";
let afterStatus = "";

function run(command: string[], cwd: string, env: Record<string, string> = {}): RunResult {
    const p = Bun.spawnSync(command, {
        cwd,
        env: {...process.env, ...env},
        stdout: "pipe",
        stderr: "pipe",
    });
    return {
        exitCode: p.exitCode,
        stdout: p.stdout.toString(),
        stderr: p.stderr.toString(),
    };
}

function git(...args: string[]): string {
    const r = run(["git", ...args], ROOT);
    if (r.exitCode !== 0) {
        throw new Error(`git ${args.join(" ")} failed: ${r.stderr}`);
    }
    return r.stdout;
}

function isolatedEnv(): Record<string, string> {
    return {
        ...env,
        PARAX_HOST: "codex",
    };
}

function brokenCrossSkillReferences(skillsDir: string, skills: string[]): string[] {
    const failures: string[] = [];
    for (const skill of skills) {
        const prose = readFileSync(join(skillsDir, skill, "SKILL.md"), "utf8");
        if (prose.includes("${PARAX_SKILLS_ROOT:-$HOME/.codex/skills}/parax-")) {
            failures.push(`${skill} still points to a legacy flat Codex skill`);
        }
        for (const match of prose.matchAll(
            /\$\{PARAX_SKILLS_ROOT:-\$HOME\/\.codex\/skills\/parax\/codex-marketplace\/plugins\/parax\/skills\}\/([^/\s`]+)\/SKILL\.md/g,
        )) {
            if (!existsSync(join(skillsDir, match[1]!, "SKILL.md"))) {
                failures.push(`${skill} points to missing Codex plugin skill ${match[1]}`);
            }
        }
    }
    return failures;
}

beforeAll(() => {
    sandbox = mkdtempSync(join(tmpdir(), "parax-npm-codex-"));
    home = join(sandbox, "home");
    configDir = join(home, ".claude");
    installRoot = join(sandbox, "npm-prefix");
    const packDir = join(sandbox, "pack");
    const cwd = join(sandbox, "cwd");
    env = lifecycleEnvironment(sandbox, {
        HOME: home,
        CLAUDE_CONFIG_DIR: configDir,
        PARAX_STATE_ROOT: join(sandbox, "parax-state"),
        npm_config_prefix: installRoot,
        PARAX_BROWSER_EXECUTABLE_PATH: BROWSER_EXECUTABLE,
    });
    for (const dir of [home, configDir, installRoot, packDir, cwd]) {
        mkdirSync(dir, {recursive: true});
    }

    beforeHead = git("rev-parse", "HEAD");
    beforeRefs = git("for-each-ref", "--format=%(refname):%(objectname)", "refs/heads");
    beforeStatus = git("status", "--porcelain=v1");

    const pack = run(["npm", "pack", "--json", "--pack-destination", packDir], ROOT, isolatedEnv());
    if (pack.exitCode !== 0) {
        installResult = pack;
    } else {
        const packed = JSON.parse(pack.stdout) as Array<{filename: string}>;
        const tarball = join(packDir, packed[0]!.filename);
        installResult = run([
            "npm", "install", "--prefix", installRoot, "--no-audit", "--no-fund",
            "--ignore-scripts", tarball,
        ], cwd, isolatedEnv());
        installedPackage = join(installRoot, "node_modules", "parax-skills");
        if (installResult.exitCode === 0) {
            const cli = join(installRoot, "node_modules", ".bin", "parax");
            setupResult = run([
                cli,
                "setup", "--host", "codex", "--quiet",
            ], cwd, isolatedEnv());
            if (setupResult.exitCode === 0) {
                const runtime = join(home, ".codex", "skills", "parax");
                const identity = {
                    name: "parax",
                    marketplace: "parax-local",
                    version: PACKAGE_VERSION,
                };
                const paths = codexPluginPaths(runtime, identity, isolatedEnv());
                const initialPlugins = run(
                    ["codex", "plugin", "list", "--json"],
                    cwd,
                    isolatedEnv(),
                );
                if (initialPlugins.exitCode === 0) {
                    const initial = (
                        JSON.parse(initialPlugins.stdout) as {
                            installed?: Array<{pluginId?: unknown; enabled?: unknown}>;
                        }
                    ).installed?.find((row) => row.pluginId === "parax@parax-local");
                    initialPluginEnabled = typeof initial?.enabled === "boolean"
                        ? initial.enabled
                        : null;
                }
                setCodexPluginEnabled(paths.configFile, "parax@parax-local", false);
                appendFileSync(join(paths.cacheRoot, "skills", "plan", "SKILL.md"), "stale\n");
                repairResult = run([cli, "setup", "--repair", "--quiet"], cwd, isolatedEnv());
                if (repairResult.exitCode === 0) {
                    cacheRepaired = pluginTreesMatch(paths.sourceRoot, paths.cacheRoot);
                    const plugins = run(
                        ["codex", "plugin", "list", "--json"],
                        cwd,
                        isolatedEnv(),
                    );
                    if (plugins.exitCode === 0) {
                        const installed = (
                            JSON.parse(plugins.stdout) as {
                                installed?: Array<{pluginId?: unknown; enabled?: unknown}>;
                            }
                        ).installed?.find((row) => row.pluginId === "parax@parax-local");
                        repairedPluginEnabled = typeof installed?.enabled === "boolean"
                            ? installed.enabled
                            : null;
                    }
                    repairDoctorResult = run([cli, "doctor"], cwd, isolatedEnv());
                }
            }
        }
    }

    afterHead = git("rev-parse", "HEAD");
    afterRefs = git("for-each-ref", "--format=%(refname):%(objectname)", "refs/heads");
    afterStatus = git("status", "--porcelain=v1");
}, PACK_INSTALL_TIMEOUT_MS);

afterAll(() => {
    if (sandbox) {
        rmSync(sandbox, {recursive: true, force: true});
    }
});

describe("npm packaged installation selects Codex", () => {
    test("the inert tarball installation and installed CLI setup succeed in the isolated prefix", () => {
        expect(installResult.exitCode, `${installResult.stdout}\n${installResult.stderr}`).toBe(0);
        expect(setupResult.exitCode, `${setupResult.stdout}\n${setupResult.stderr}`).toBe(0);
        expect(realpathSync(installedPackage).startsWith(realpathSync(sandbox))).toBe(true);
        expect(realpathSync(installedPackage).startsWith(realpathSync(ROOT))).toBe(false);
    });

    test("repair refreshes a damaged cache and preserves the disabled plugin state", () => {
        expect(repairResult.exitCode, `${repairResult.stdout}\n${repairResult.stderr}`).toBe(0);
        expect(cacheRepaired).toBe(true);
        expect(repairedPluginEnabled).toBe(false);
        expect(repairDoctorResult.exitCode, `${repairDoctorResult.stdout}\n${repairDoctorResult.stderr}`)
            .toBe(0);
        expect(repairDoctorResult.stdout).toContain("Codex plugin parax@parax-local (disabled)");
        expect(repairDoctorResult.stdout).toContain("HEALTHY");
    });

    test("explicit setup creates the Codex runtime and namespaced local plugin", () => {
        const runtimeRoot = join(home, ".codex", "skills", "parax");
        for (const asset of ["assets", "bin", "lib", "docs", "skills"]) {
            const target = join(runtimeRoot, asset);
            expect(lstatSync(target).isSymbolicLink(), `${asset} still depends on the package cache`)
                .toBe(false);
            expect(realpathSync(target).startsWith(realpathSync(runtimeRoot))).toBe(true);
            expect(realpathSync(target).startsWith(realpathSync(installedPackage))).toBe(false);
        }
        expect(readFileSync(join(runtimeRoot, "assets", "pretext", "pretext.js")))
            .toEqual(readFileSync(join(ROOT, "assets", "pretext", "pretext.js")));
        expect(readFileSync(join(runtimeRoot, "assets", "pretext", "LICENSE")))
            .toEqual(readFileSync(join(ROOT, "assets", "pretext", "LICENSE")));

        const marketplaceRoot = join(runtimeRoot, "codex-marketplace");
        const pluginRoot = join(marketplaceRoot, "plugins", "parax");
        const skillsDir = join(pluginRoot, "skills");
        const cacheRoot = join(env.CODEX_HOME, "plugins", "cache", "parax-local", "parax", "1.0.0");
        const skills = readdirSync(skillsDir).sort();
        expect(skills).toHaveLength(24);
        expect(skills).toEqual(expect.arrayContaining([
            "plan",
            "qa",
            "qa-only",
            "plan-design-review",
            "ship",
            "plan-tune",
        ]));
        for (const skipped of ["codex", "careful", "freeze", "unfreeze"]) {
            expect(skills).not.toContain(skipped);
        }
        expect(existsSync(join(skillsDir, "plan", "SKILL.md"))).toBe(true);
        expect(existsSync(join(skillsDir, "plan", "agents", "openai.yaml"))).toBe(true);
        expect(existsSync(join(pluginRoot, "hooks"))).toBe(false);
        expect(existsSync(join(cacheRoot, "hooks"))).toBe(false);
        expect(readFileSync(join(cacheRoot, ".codex-plugin", "plugin.json")))
            .toEqual(readFileSync(join(pluginRoot, ".codex-plugin", "plugin.json")));

        const codexSkillsRoot = join(env.CODEX_HOME, "skills");
        expect(readdirSync(codexSkillsRoot).filter((entry) => entry.startsWith("parax-")))
            .toEqual([]);
        expect(brokenCrossSkillReferences(skillsDir, skills)).toEqual([]);

        const plugins = run(["codex", "plugin", "list", "--json"], sandbox, isolatedEnv());
        expect(plugins.exitCode, `${plugins.stdout}\n${plugins.stderr}`).toBe(0);
        const installed = (JSON.parse(plugins.stdout) as {installed?: Array<Record<string, unknown>>})
            .installed?.find((row) => row.pluginId === "parax@parax-local");
        expect(initialPluginEnabled).toBe(true);
        expect(installed).toMatchObject({
            pluginId: "parax@parax-local",
            version: PACKAGE_VERSION,
            installed: true,
            enabled: false,
        });
    });

    test("the cross-skill path guard rejects a legacy flat Codex path", () => {
        const skillPath = join(installedPackage, ".agents", "skills", "autoplan", "SKILL.md");
        const source = readFileSync(skillPath, "utf8");
        const current = "${PARAX_SKILLS_ROOT:-$HOME/.codex/skills/parax/codex-marketplace/plugins/parax/skills}/plan-review/SKILL.md";
        const former = "${PARAX_SKILLS_ROOT:-$HOME/.codex/skills}/parax-plan-review/SKILL.md";
        expect(source).toContain(current);
        writeFileSync(skillPath, source.replace(current, former));
        try {
            const mutated = readFileSync(skillPath, "utf8");
            expect(mutated).not.toContain(current);
            expect(brokenCrossSkillReferences(
                join(installedPackage, ".agents", "skills"),
                ["autoplan"],
            )).toEqual(["autoplan still points to a legacy flat Codex skill"]);
        } finally {
            writeFileSync(skillPath, source);
        }
    });

    test("Codex selection creates no Claude runtime, skills, or settings", () => {
        expect(existsSync(join(home, ".parax", "runtime"))).toBe(false);
        expect(existsSync(join(home, ".claude", "skills"))).toBe(false);
        expect(existsSync(join(configDir, "settings.json"))).toBe(false);
    });

    test("the packaged Codex lifecycle never mutates the real repository", () => {
        expect(afterHead).toBe(beforeHead);
        expect(afterRefs).toBe(beforeRefs);
        expect(afterStatus).toBe(beforeStatus);
    });
});
