import {afterAll, beforeAll, describe, expect, test} from "bun:test";
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

/**
 * Tier: gate. Cost: free. Method: real npm tarball + inert install + installed
 * production CLI setup/uninstall subprocesses, then owned/foreign artifact inspection.
 */
const ROOT = join(import.meta.dir, "..");
const HOOK_SOURCE = "parax-npm-setup";
type RunResult = {exitCode: number; stdout: string; stderr: string};

let sandbox = "";
let home = "";
let configDir = "";
let stateRoot = "";
let installedPackage = "";
let installResult: RunResult = {exitCode: -1, stdout: "", stderr: "install did not run"};
let setupResult: RunResult = {exitCode: -1, stdout: "", stderr: "setup did not run"};
let previewResult: RunResult = {exitCode: -1, stdout: "", stderr: "preview did not run"};
let uninstallResult: RunResult = {exitCode: -1, stdout: "", stderr: "uninstall did not run"};
let beforeHead = "";
let afterHead = "";
let beforeRefs = "";
let afterRefs = "";
let beforeStatus = "";
let afterStatus = "";

function run(command: string[], cwd: string, env: Record<string, string> = {}, input?: string): RunResult {
    const result = Bun.spawnSync(command, {
        cwd,
        env: {...process.env, ...env},
        stdin: input === undefined ? undefined : Buffer.from(input),
        stdout: "pipe",
        stderr: "pipe",
    });
    return {
        exitCode: result.exitCode,
        stdout: result.stdout.toString(),
        stderr: result.stderr.toString(),
    };
}

function git(...args: string[]): string {
    const result = run(["git", ...args], ROOT);
    if (result.exitCode !== 0) {
        throw new Error(`git ${args.join(" ")} failed: ${result.stderr}`);
    }
    return result.stdout;
}

function isolatedEnv(): Record<string, string> {
    return {
        HOME: home,
        CLAUDE_CONFIG_DIR: configDir,
        PARAX_STATE_ROOT: stateRoot,
        XDG_CACHE_HOME: join(sandbox, "xdg-cache"),
        XDG_CONFIG_HOME: join(sandbox, "xdg-config"),
        npm_config_cache: join(sandbox, "npm-cache"),
        npm_config_userconfig: join(sandbox, "npmrc"),
        npm_config_update_notifier: "false",
    };
}

beforeAll(() => {
    sandbox = mkdtempSync(join(tmpdir(), "parax-npm-uninstall-"));
    home = join(sandbox, "home");
    configDir = join(home, ".claude");
    stateRoot = join(sandbox, "state");
    const installRoot = join(sandbox, "npm-prefix");
    const packDir = join(sandbox, "pack");
    const cwd = join(sandbox, "cwd");
    for (const dir of [home, configDir, stateRoot, installRoot, packDir, cwd]) {
        mkdirSync(dir, {recursive: true});
    }
    writeFileSync(join(stateRoot, "sentinel"), "keep\n");
    const foreignSkill = join(configDir, "skills", "parax-private");
    mkdirSync(foreignSkill, {recursive: true});
    writeFileSync(join(foreignSkill, "SKILL.md"), "foreign\n");
    writeFileSync(join(configDir, "settings.json"), JSON.stringify({
        theme: "dark",
        hooks: {Stop: [{hooks: [{type: "command", command: "/company/stop"}]}]},
    }, null, 2) + "\n");

    beforeHead = git("rev-parse", "HEAD");
    beforeRefs = git("for-each-ref", "--format=%(refname):%(objectname)", "refs/heads");
    beforeStatus = git("status", "--porcelain=v1");

    const pack = run(["npm", "pack", "--json", "--pack-destination", packDir], ROOT, isolatedEnv());
    if (pack.exitCode === 0) {
        const packed = JSON.parse(pack.stdout) as Array<{filename: string}>;
        const tarball = join(packDir, packed[0]!.filename);
        installResult = run([
            "npm", "install", "--prefix", installRoot, "--no-audit", "--no-fund",
            "--ignore-scripts", tarball,
        ], cwd, isolatedEnv());
        installedPackage = join(installRoot, "node_modules", "parax-skills");
        const cli = join(installRoot, "node_modules", ".bin", "parax");
        if (installResult.exitCode === 0) {
            setupResult = run([cli, "setup", "--host", "claude", "--quiet"], cwd, isolatedEnv());
        }
        if (setupResult.exitCode === 0) {
            previewResult = run([cli, "uninstall", "--keep-state"], cwd, isolatedEnv(), "n\n");
            uninstallResult = run([cli, "uninstall", "--force", "--keep-state"], cwd, isolatedEnv());
        }
    } else {
        installResult = pack;
    }

    afterHead = git("rev-parse", "HEAD");
    afterRefs = git("for-each-ref", "--format=%(refname):%(objectname)", "refs/heads");
    afterStatus = git("status", "--porcelain=v1");
});

afterAll(() => {
    if (sandbox) {
        rmSync(sandbox, {recursive: true, force: true});
    }
});

describe("npm packaged uninstall reverses self-managed Claude setup", () => {
    test("the installed production CLI completes setup, preview, and uninstall", () => {
        expect(installResult.exitCode, `${installResult.stdout}\n${installResult.stderr}`).toBe(0);
        expect(setupResult.exitCode, `${setupResult.stdout}\n${setupResult.stderr}`).toBe(0);
        expect(previewResult.exitCode, `${previewResult.stdout}\n${previewResult.stderr}`).toBe(0);
        expect(previewResult.stdout).toContain(join(home, ".parax", "runtime"));
        expect(previewResult.stdout).toContain("Aborted.");
        expect(uninstallResult.exitCode, `${uninstallResult.stdout}\n${uninstallResult.stderr}`).toBe(0);
        expect(existsSync(join(installedPackage, "package.json"))).toBe(true);
    });

    test("uninstall removes runtime, owned skills, and owned hooks", () => {
        expect(existsSync(join(home, ".parax", "runtime"))).toBe(false);
        expect(existsSync(join(configDir, "skills", "parax-plan"))).toBe(false);
        const settings = JSON.parse(readFileSync(join(configDir, "settings.json"), "utf8")) as {
            theme?: string;
            hooks?: Record<string, Array<{_parax_source?: string}>>;
        };
        expect(settings.theme).toBe("dark");
        expect(settings.hooks?.Stop).toHaveLength(1);
        expect(Object.values(settings.hooks ?? {}).flat().some((entry) => entry._parax_source === HOOK_SOURCE))
            .toBe(false);
    });

    test("--keep-state preserves state and foreign same-prefix skills", () => {
        expect(readFileSync(join(stateRoot, "sentinel"), "utf8")).toBe("keep\n");
        expect(readFileSync(join(configDir, "skills", "parax-private", "SKILL.md"), "utf8"))
            .toBe("foreign\n");
    });

    test("the install/setup/uninstall chain never mutates the real repository", () => {
        expect(afterHead).toBe(beforeHead);
        expect(afterRefs).toBe(beforeRefs);
        expect(afterStatus).toBe(beforeStatus);
    });
});
