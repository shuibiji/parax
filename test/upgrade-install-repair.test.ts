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
import {PACK_INSTALL_TIMEOUT_MS} from "./helpers/fixture-dirs.ts";

const ROOT = join(import.meta.dir, "..");
const PACKAGE_NAME = (JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as {name: string}).name;
const OLD = "UPGRADE_REPAIR_FIXTURE=old";
const NEW = "UPGRADE_REPAIR_FIXTURE=new";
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
    const result = run(["git", ...args], ROOT);
    if (result.exitCode !== 0) {
        throw new Error(`git ${args.join(" ")} failed: ${result.stderr}`);
    }
    return result.stdout;
}

function upgradeBash(): string {
    const skill = readFileSync(join(ROOT, "skills", "parax-upgrade", "SKILL.md"), "utf8");
    const step = /^### Step 3:.*$(\n[\s\S]*?)(?=^### Step 4:)/m.exec(skill)?.[1] ?? "";
    const block = [...step.matchAll(/```bash\n([\s\S]*?)```/g)]
        .map((match) => match[1]!)
        .find((candidate) => candidate.includes("PARAX_UPGRADE_OK"));
    if (!block) {
        throw new Error("Step 3 has no executable install + host-repair bash block");
    }
    return block;
}

function env(fakeBin: string, targetHome = home): Record<string, string> {
    return {
        HOME: targetHome,
        CLAUDE_CONFIG_DIR: join(targetHome, ".claude"),
        PARAX_STATE_ROOT: join(sandbox, "state"),
        PATH: `${fakeBin}:${process.env.PATH ?? ""}`,
        XDG_CACHE_HOME: join(sandbox, "xdg-cache"),
        XDG_CONFIG_HOME: join(sandbox, "xdg-config"),
        npm_config_cache: join(sandbox, "npm-cache"),
        npm_config_userconfig: join(sandbox, "npmrc"),
        npm_config_update_notifier: "false",
    };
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
    const skillText = readFileSync(sourceSkill, "utf8");
    const templateText = readFileSync(sourceTemplate, "utf8");
    writeFileSync(sourceSkill, `${skillText}\n${OLD}\n`);
    writeFileSync(sourceTemplate, `${templateText}\n${OLD}\n`);
    writeFileSync(newSkill, `${skillText}\n${NEW}\n`);
    writeFileSync(newTemplate, `${templateText}\n${NEW}\n`);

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
    rmSync(join(codexRuntime, ".parax-owned.json"), {force: true});
    rmSync(join(codexRuntime, "bin"), {recursive: true, force: true});
    symlinkSync(join(packageRoot, "bin"), join(codexRuntime, "bin"));

    const npm = join(fakeBin, "npm");
    const npmRoot = dirname(packageRoot);
    const calls = join(sandbox, "npm-calls");
    writeFileSync(npm, `#!/bin/sh
printf '%s\\n' "$*" >> ${JSON.stringify(calls)}
case "$1 $2" in
  "install -g")
    cp ${JSON.stringify(newSkill)} ${JSON.stringify(sourceSkill)}
    cp ${JSON.stringify(newTemplate)} ${JSON.stringify(sourceTemplate)}
    ;;
  "root -g") printf '%s\\n' ${JSON.stringify(npmRoot)} ;;
  *) exit 91 ;;
esac
`);
    chmodSync(npm, 0o755);

    const script = `_WANT_NAME=${JSON.stringify(PACKAGE_NAME)}\n${upgradeBash()}`;
    chain = run(["bash", "-c", script], cwd, env(fakeBin));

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
    return readFileSync(join(home, ".parax", "runtime", "claude-skills", "parax-plan", "SKILL.md"), "utf8");
}

function codexPlan(): string {
    return readFileSync(join(home, ".codex", "skills", "parax-plan", "SKILL.md"), "utf8");
}

function installedSkills(path: string): string[] {
    if (!existsSync(path)) {
        return [];
    }
    return readdirSync(path).filter((name) => name.startsWith("parax-")).sort();
}

function codexSkill(name: string): string {
    return readFileSync(join(home, ".codex", "skills", `parax-${name}`, "SKILL.md"), "utf8");
}

describe("npm upgrade repairs every installed host", () => {
    test("an explicit both choice installs each host's complete supported skill set", () => {
        expect(bothSetup.exitCode, `${bothSetup.stdout}\n${bothSetup.stderr}`).toBe(0);
        const claudeSkills = installedSkills(join(bothHome, ".claude", "skills"));
        const codexSkills = installedSkills(join(bothHome, ".codex", "skills"));
        expect(claudeSkills).toHaveLength(28);
        expect(codexSkills).toHaveLength(24);
        expect(claudeSkills).toContain("parax-qa");
        expect(codexSkills).toContain("parax-qa-only");
        expect(claudeSkills).toContain("parax-plan-design-review");
        expect(codexSkills).toContain("parax-plan-design-review");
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
        expect(existsSync(packageRoot)).toBe(true);
        expect(realpathSync(packageRoot).startsWith(realpathSync(sandbox))).toBe(true);
        const calls = readFileSync(join(sandbox, "npm-calls"), "utf8").trim().split("\n");
        expect(calls).toEqual([`install -g ${PACKAGE_NAME}@latest`, "root -g"]);
    });

    test("a host-repair failure exits without claiming upgrade success", () => {
        const failure = mkdtempSync(join(sandbox, "repair-failure-"));
        const failureHome = join(failure, "home");
        const fakeBin = join(failure, "bin");
        const npmRoot = join(failure, "node_modules");
        const failedPackage = join(npmRoot, PACKAGE_NAME);
        mkdirSync(join(failedPackage), {recursive: true});
        mkdirSync(fakeBin, {recursive: true});
        writeFileSync(join(failedPackage, "setup.ts"), "process.exit(1);\n");
        writeFileSync(join(fakeBin, "npm"), `#!/bin/sh
case "$1 $2" in
  "install -g") exit 0 ;;
  "root -g") printf '%s\\n' ${JSON.stringify(npmRoot)} ;;
  *) exit 91 ;;
esac
`);
        chmodSync(join(fakeBin, "npm"), 0o755);

        const result = run(
            ["bash", "-c", `_WANT_NAME=${JSON.stringify(PACKAGE_NAME)}\n${upgradeBash()}`],
            failure,
            {
                ...env(fakeBin),
                HOME: failureHome,
                CLAUDE_CONFIG_DIR: join(failureHome, ".claude"),
            },
        );
        expect(result.exitCode).not.toBe(0);
        expect(result.stdout).toContain("PARAX_HOST_REPAIR_FAILED");
        expect(result.stdout).not.toContain("PARAX_UPGRADE_OK");
        expect(existsSync(join(failureHome, ".parax", "just-upgraded-from"))).toBe(false);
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
