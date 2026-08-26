/**
 * @fileoverview Upgrading the npm package must refresh every parax-owned host installation.
 *
 * Tier: gate. Cost: free. Method: real npm tarball install + production setup for
 * Claude and Codex + stubbed npm replacement + extracted upgrade bash + artifact inspection.
 * HOME, npm prefix/cache, Claude config, state, and cwd are isolated. The checkout is packed
 * but never written; HEAD, refs, and status must remain byte-identical.
 */
import {afterAll, beforeAll, describe, expect, test} from "bun:test";
import {
    chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync,
    rmSync, symlinkSync, writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {dirname, join} from "node:path";
import {chromium} from "playwright";
import {
    codexPluginPaths,
    listInstalledCodexPlugins,
    setCodexPluginEnabled,
} from "../lib/codex-plugin.ts";
import {PACK_INSTALL_TIMEOUT_MS} from "./helpers/fixture-dirs.ts";
import {lifecycleEnvironment, type LifecycleEnvironment} from "./helpers/lifecycle-isolation.ts";

const ROOT = join(import.meta.dir, "..");
const PACKAGE_METADATA = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as {
    name: string;
    version: string;
};
const PACKAGE_NAME = PACKAGE_METADATA.name;
const LOCAL_VERSION = PACKAGE_METADATA.version;
const OLD = "UPGRADE_REPAIR_FIXTURE=old";
const NEW = "UPGRADE_REPAIR_FIXTURE=new";
const REMOTE_VERSION = "9.0.0";
const BROWSER_EXECUTABLE = process.env.PARAX_BROWSER_EXECUTABLE_PATH
    ?? Bun.which("google-chrome")
    ?? Bun.which("chromium")
    ?? Bun.which("chromium-browser")
    ?? chromium.executablePath();
type Result = {exitCode: number; stdout: string; stderr: string};

let sandbox = "";
let home = "";
let bothHome = "";
let configDir = "";
let packageRoot = "";
let bothSetup: Result = {exitCode: -1, stdout: "", stderr: "both-host setup did not run"};
let chain: Result = {exitCode: -1, stdout: "", stderr: "upgrade chain did not run"};
let noInstallRepair: Result = {exitCode: -1, stdout: "", stderr: "empty repair did not run"};
let claudeOnlyRepair: Result = {exitCode: -1, stdout: "", stderr: "Claude-only repair did not run"};
let claudeOnlyRepairCreatedCodex = false;
let upgradedPluginEnabled: boolean | null = null;
let beforeHead = "";
let afterHead = "";
let beforeRefs = "";
let afterRefs = "";
let beforeStatus = "";
let afterStatus = "";

function run(command: string[], cwd: string, env: Record<string, string> = {}): Result {
    const p = Bun.spawnSync(command, {
        cwd,
        env: {...process.env, ...env},
        stdout: "pipe",
        stderr: "pipe",
    });
    return {exitCode: p.exitCode, stdout: p.stdout.toString(), stderr: p.stderr.toString()};
}

function git(...args: string[]): string {
    const result = run(["git", ...args], ROOT, lifecycleEnvironment(sandbox, {
        HOME: home,
        CLAUDE_CONFIG_DIR: configDir,
        PARAX_STATE_ROOT: join(sandbox, "state"),
        PARAX_BROWSER_EXECUTABLE_PATH: BROWSER_EXECUTABLE,
    }));
    if (result.exitCode !== 0) {
        throw new Error(`git ${args.join(" ")} failed: ${result.stderr}`);
    }
    return result.stdout;
}

function env(
    fakeBin: string,
    targetHome = home,
    targetState = join(sandbox, "state"),
): LifecycleEnvironment {
    return lifecycleEnvironment(sandbox, {
        HOME: targetHome,
        CLAUDE_CONFIG_DIR: join(targetHome, ".claude"),
        PARAX_STATE_ROOT: targetState,
        PATH: `${fakeBin}:${process.env.PATH ?? ""}`,
        PARAX_BROWSER_EXECUTABLE_PATH: BROWSER_EXECUTABLE,
    });
}

beforeAll(() => {
    sandbox = mkdtempSync(join(tmpdir(), "parax-upgrade-repair-"));
    home = join(sandbox, "home");
    bothHome = join(sandbox, "both-home");
    configDir = join(home, ".claude");
    const prefix = join(sandbox, "npm-prefix");
    const packDir = join(sandbox, "pack");
    const cwd = join(sandbox, "cwd");
    const fakeBin = join(sandbox, "fake-bin");
    for (const dir of [home, bothHome, configDir, prefix, packDir, cwd, fakeBin]) {
        mkdirSync(dir, {recursive: true});
    }

    beforeHead = git("rev-parse", "HEAD");
    beforeRefs = git("for-each-ref", "--format=%(refname):%(objectname)", "refs/heads");
    beforeStatus = git("status", "--porcelain=v1");

    const pack = run(["npm", "pack", "--json", "--pack-destination", packDir], ROOT, env(fakeBin));
    if (pack.exitCode !== 0) {
        chain = pack;
        return;
    }
    const tarball = join(packDir, (JSON.parse(pack.stdout) as Array<{filename: string}>)[0]!.filename);
    const install = run([
        "npm", "install", "--prefix", prefix, "--no-audit", "--no-fund", "--ignore-scripts", tarball,
    ], cwd, env(fakeBin));
    if (install.exitCode !== 0) {
        chain = install;
        return;
    }

    packageRoot = join(prefix, "node_modules", PACKAGE_NAME);
    const sourceSkill = join(packageRoot, "skills", "plan", "SKILL.md");
    const sourceTemplate = join(packageRoot, "skills", "plan", "SKILL.md.tmpl");
    const newSkill = join(sandbox, "new-SKILL.md");
    const newTemplate = join(sandbox, "new-SKILL.md.tmpl");
    const newManifest = join(sandbox, "new-package.json");
    const skillText = readFileSync(sourceSkill, "utf8");
    const templateText = readFileSync(sourceTemplate, "utf8");
    const manifest = JSON.parse(readFileSync(join(packageRoot, "package.json"), "utf8")) as Record<string, unknown>;
    writeFileSync(sourceSkill, `${skillText}\n${OLD}\n`);
    writeFileSync(sourceTemplate, `${templateText}\n${OLD}\n`);
    writeFileSync(newSkill, `${skillText}\n${NEW}\n`);
    writeFileSync(newTemplate, `${templateText}\n${NEW}\n`);
    writeFileSync(newManifest, JSON.stringify({...manifest, version: REMOTE_VERSION}, null, 2));

    const cli = join(prefix, "node_modules", ".bin", "parax");
    bothSetup = run([cli, "setup", "--host", "both", "--quiet"], cwd, env(fakeBin, bothHome));
    if (bothSetup.exitCode !== 0) {
        chain = bothSetup;
        return;
    }
    noInstallRepair = run([cli, "setup", "--repair", "--quiet"], cwd, env(fakeBin));

    const claudeSetup = run([cli, "setup", "--host", "claude", "--quiet"], cwd, env(fakeBin));
    if (claudeSetup.exitCode !== 0) {
        chain = claudeSetup;
        return;
    }
    claudeOnlyRepair = run([cli, "setup", "--repair", "--quiet"], cwd, env(fakeBin));
    claudeOnlyRepairCreatedCodex = existsSync(join(home, ".codex", "skills", "parax"));

    const codexSetup = run([cli, "setup", "--host", "codex", "--quiet"], cwd, env(fakeBin));
    if (codexSetup.exitCode !== 0) {
        chain = codexSetup;
        return;
    }
    // A package-backed bin symlink is accepted as ownership proof when the marker is absent.
    const codexRuntime = join(home, ".codex", "skills", "parax");
    const codexPaths = codexPluginPaths(codexRuntime, {
        name: "parax",
        marketplace: "parax-local",
        version: LOCAL_VERSION,
    }, env(fakeBin));
    setCodexPluginEnabled(codexPaths.configFile, "parax@parax-local", false);
    rmSync(join(codexRuntime, ".parax-owned.json"), {force: true});
    rmSync(join(codexRuntime, "bin"), {recursive: true, force: true});
    symlinkSync(join(packageRoot, "bin"), join(codexRuntime, "bin"));

    const npm = join(fakeBin, "npm");
    const npmRoot = dirname(packageRoot);
    const calls = join(sandbox, "npm-calls");
    writeFileSync(npm, `#!/bin/sh
printf '%s\\n' "$*" >> ${JSON.stringify(calls)}
case "$1 $2" in
  "view ${PACKAGE_NAME}")
    case "$3" in
      description) printf '%s\\n' ${JSON.stringify((JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as {description: string}).description)} ;;
      version) printf '%s\\n' ${JSON.stringify(REMOTE_VERSION)} ;;
      *) exit 91 ;;
    esac
    ;;
  "install --global")
    cp ${JSON.stringify(newSkill)} ${JSON.stringify(sourceSkill)}
    cp ${JSON.stringify(newTemplate)} ${JSON.stringify(sourceTemplate)}
    cp ${JSON.stringify(newManifest)} ${JSON.stringify(join(packageRoot, "package.json"))}
    ;;
  "root --global") printf '%s\\n' ${JSON.stringify(npmRoot)} ;;
  *) exit 91 ;;
esac
`);
    chmodSync(npm, 0o755);

    chain = run(
        [process.execPath, join(packageRoot, "bin", "parax-upgrade.ts")],
        cwd,
        env(fakeBin),
    );
    if (chain.exitCode === 0) {
        const plugin = listInstalledCodexPlugins(ROOT, {...process.env, ...env(fakeBin)})
            .find((row) => row.pluginId === "parax@parax-local");
        upgradedPluginEnabled = typeof plugin?.enabled === "boolean" ? plugin.enabled : null;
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

function claudePlan(): string {
    return readFileSync(
        join(home, ".parax", "runtime", "claude-plugin", "skills", "plan", "SKILL.md"),
        "utf8",
    );
}

function codexPlan(): string {
    return readFileSync(join(
        home,
        ".codex",
        "skills",
        "parax",
        "codex-marketplace",
        "plugins",
        "parax",
        "skills",
        "plan",
        "SKILL.md",
    ), "utf8");
}

function installedSkills(path: string): string[] {
    if (!existsSync(path)) {
        return [];
    }
    return readdirSync(path).sort();
}

function codexSkill(name: string): string {
    return readFileSync(join(
        home,
        ".codex",
        "skills",
        "parax",
        "codex-marketplace",
        "plugins",
        "parax",
        "skills",
        name,
        "SKILL.md",
    ), "utf8");
}

describe("npm upgrade repairs every installed host", () => {
    test("an explicit both choice installs each host's complete supported skill set", () => {
        expect(bothSetup.exitCode, `${bothSetup.stdout}\n${bothSetup.stderr}`).toBe(0);
        const claudeSkills = readdirSync(
            join(bothHome, ".claude", "skills", "parax", "skills"),
        ).sort();
        const codexSkills = installedSkills(join(
            bothHome,
            ".codex",
            "skills",
            "parax",
            "codex-marketplace",
            "plugins",
            "parax",
            "skills",
        ));
        expect(claudeSkills).toHaveLength(28);
        expect(codexSkills).toHaveLength(24);
        expect(claudeSkills).toContain("qa");
        expect(codexSkills).toContain("qa-only");
        expect(claudeSkills).toContain("plan-design-review");
        expect(codexSkills).toContain("plan-design-review");
        expect(codexSkills).not.toContain("freeze");
        expect(codexSkills).not.toContain("unfreeze");
    });

    test("ownership records the package, not a discarded per-skill selection", () => {
        for (const marker of [
            join(bothHome, ".parax", "runtime", ".parax-owned.json"),
            join(bothHome, ".codex", "skills", "parax", ".parax-owned.json"),
        ]) {
            const parsed = JSON.parse(readFileSync(marker, "utf8")) as Record<string, unknown>;
            expect(parsed.package).toBe(PACKAGE_NAME);
            expect(parsed).not.toHaveProperty("requestedSkills");
            expect(parsed).not.toHaveProperty("skills");
        }
    });

    test("repair fails closed when parax owns no host installation", () => {
        expect(noInstallRepair.exitCode).not.toBe(0);
        expect(noInstallRepair.stderr).toContain("no parax-owned host installation found");
    });

    test("repair preserves host selection instead of installing whichever CLI is on PATH", () => {
        expect(claudeOnlyRepair.exitCode, `${claudeOnlyRepair.stdout}\n${claudeOnlyRepair.stderr}`).toBe(0);
        expect(claudeOnlyRepairCreatedCodex).toBe(false);
    });

    test("the extracted production chain installs, locates the new package, and repairs successfully", () => {
        expect(chain.exitCode, `${chain.stdout}\n${chain.stderr}`).toBe(0);
        expect(chain.stdout).toContain("PARAX_UPGRADE_OK");
        expect(upgradedPluginEnabled).toBe(false);
        expect(existsSync(join(
            home,
            ".codex",
            "plugins",
            "cache",
            "parax-local",
            "parax",
            REMOTE_VERSION,
        ))).toBe(true);
        expect(existsSync(packageRoot)).toBe(true);
        expect(realpathSync(packageRoot).startsWith(realpathSync(sandbox))).toBe(true);
        const calls = readFileSync(join(sandbox, "npm-calls"), "utf8").trim().split("\n");
        expect(calls).toEqual([
            `view ${PACKAGE_NAME} description`,
            `view ${PACKAGE_NAME} version`,
            `install --global ${PACKAGE_NAME}@latest`,
            "root --global",
        ]);
    });

    test("a host-repair failure exits without claiming upgrade success", () => {
        const failure = mkdtempSync(join(sandbox, "repair-failure-"));
        const failureHome = join(failure, "home");
        const failureState = join(failure, "parax-state");
        const fakeBin = join(failure, "bin");
        const npmRoot = join(failure, "node_modules");
        const failedPackage = join(npmRoot, PACKAGE_NAME);
        const runtime = join(failureHome, ".parax", "runtime");
        const manifest = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as {
            name: string;
            version: string;
            description: string;
        };
        mkdirSync(failedPackage, {recursive: true});
        mkdirSync(fakeBin, {recursive: true});
        mkdirSync(runtime, {recursive: true});
        writeFileSync(join(runtime, "package.json"), JSON.stringify(manifest));
        writeFileSync(join(runtime, ".parax-owned.json"), JSON.stringify({
            package: manifest.name,
            version: manifest.version,
            host: "claude",
            installation: {method: "npm", mode: "global"},
        }));
        writeFileSync(join(runtime, "sentinel"), "old\n");
        writeFileSync(join(failedPackage, "package.json"), JSON.stringify({
            ...manifest,
            version: REMOTE_VERSION,
        }));
        writeFileSync(join(failedPackage, "setup.ts"), [
            'import {writeFileSync} from "node:fs";',
            'import {join} from "node:path";',
            'writeFileSync(join(process.env.HOME!, ".parax", "runtime", "sentinel"), "damaged\\n");',
            "process.exit(1);",
            "",
        ].join("\n"));
        writeFileSync(join(fakeBin, "npm"), `#!/bin/sh
case "$1 $2 $3" in
  "view ${PACKAGE_NAME} description") printf '%s\\n' ${JSON.stringify(manifest.description)} ;;
  "view ${PACKAGE_NAME} version") printf '%s\\n' ${JSON.stringify(REMOTE_VERSION)} ;;
  "install --global ${PACKAGE_NAME}@latest") exit 0 ;;
  "root --global ") printf '%s\\n' ${JSON.stringify(npmRoot)} ;;
  *) exit 91 ;;
esac
`);
        chmodSync(join(fakeBin, "npm"), 0o755);

        const result = run(
            [process.execPath, join(ROOT, "bin", "parax-upgrade.ts")],
            failure,
            env(fakeBin, failureHome, failureState),
        );
        expect(result.exitCode).not.toBe(0);
        expect(result.stdout).not.toContain("PARAX_UPGRADE_OK");
        expect(readFileSync(join(runtime, "sentinel"), "utf8")).toBe("old\n");
        expect(existsSync(join(failureState, "just-upgraded-from"))).toBe(false);
    });

    test("successful setup leaves ownership markers for future repairs", () => {
        for (const marker of [
            join(home, ".parax", "runtime", ".parax-owned.json"),
            join(home, ".codex", "skills", "parax", ".parax-owned.json"),
        ]) {
            const parsed = JSON.parse(readFileSync(marker, "utf8")) as {package?: unknown};
            expect(parsed.package).toBe(PACKAGE_NAME);
        }
    });

    test("the copied Claude canonical skill is refreshed from old to new", () => {
        expect(claudePlan()).toContain(NEW);
        expect(claudePlan()).not.toContain(OLD);
    });

    test("the generated Codex skill is rebuilt and its existing link resolves to the new content", () => {
        expect(codexPlan()).toContain(NEW);
        expect(codexPlan()).not.toContain(OLD);
    });

    test("Codex runtime contains the shared skill assets named by installed skills", () => {
        const runtime = join(home, ".codex", "skills", "parax");
        const installed = [codexSkill("implement"), codexSkill("review"), codexSkill("ship")].join("\n");

        expect(installed).toContain(
            "${PARAX_ROOT:-$HOME/.codex/skills/parax}/skills/checklists/references/<name>.md",
        );
        expect(installed).toContain(
            "${PARAX_ROOT:-$HOME/.codex/skills/parax}/skills/review/checklist.md",
        );
        expect(existsSync(join(runtime, "skills", "checklists", "SKILL.md"))).toBe(true);
        expect(existsSync(join(runtime, "skills", "review", "checklist.md"))).toBe(true);
        expect(
            readdirSync(join(runtime, "skills", "checklists", "references"))
                .filter((name) => name.endsWith(".md")).length,
        ).toBeGreaterThan(0);
    });

    test("the isolated package upgrade never mutates checkout HEAD, refs, or status", () => {
        expect(afterHead).toBe(beforeHead);
        expect(afterRefs).toBe(beforeRefs);
        expect(afterStatus).toBe(beforeStatus);
    });
});
