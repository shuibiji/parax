import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {dirname, join} from "node:path";
import {
    assertLifecycleIsolation,
    lifecycleEnvironment,
    type LifecycleEnvironment,
} from "./helpers/lifecycle-isolation.ts";

/**
 * Tier: gate. Cost: free. Method: synthetic owned/foreign symlink and settings
 * layouts fed to the production uninstall subprocess, then filesystem inspection.
 */
const ROOT = join(import.meta.dir, "..");
const BIN = join(ROOT, "bin", "parax-uninstall.ts");
const HOOK_SOURCE = "parax-npm-setup";

let guardRoot = "";
let sandbox = "";
let home = "";
let configDir = "";
let stateRoot = "";
let env: LifecycleEnvironment;

beforeEach(() => {
    guardRoot = mkdtempSync(join(tmpdir(), "parax-uninstall-"));
    sandbox = join(guardRoot, "case");
    home = join(sandbox, "home");
    configDir = join(home, ".claude");
    stateRoot = join(sandbox, "parax-state");
    mkdirSync(sandbox, {recursive: true});
    env = lifecycleEnvironment(guardRoot, {
        HOME: home,
        CLAUDE_CONFIG_DIR: configDir,
        PARAX_STATE_ROOT: stateRoot,
        PARAX_LANG: "en",
    });
    rmSync(stateRoot, {recursive: true, force: true});
});

afterEach(() => {
    rmSync(guardRoot, {recursive: true, force: true});
});

function run(
    args: string[] = [],
    input?: string,
    targetStateRoot = stateRoot,
    overrides: Record<string, string> = {},
) {
    const childEnv = {...env, PARAX_STATE_ROOT: targetStateRoot, ...overrides};
    assertLifecycleIsolation(guardRoot, childEnv);
    const result = Bun.spawnSync([process.execPath, BIN, ...args], {
        cwd: ROOT,
        env: {...process.env, ...childEnv},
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

function symlinkDirectory(source: string, target: string): void {
    mkdirSync(source, {recursive: true});
    mkdirSync(dirname(target), {recursive: true});
    symlinkSync(source, target);
}

function createLayout() {
    const runtime = join(home, ".parax", "runtime");
    const canonical = join(runtime, "claude-skills", "parax-review");
    const claudeOwned = join(configDir, "skills", "parax-review");
    const claudeForeign = join(configDir, "skills", "parax-private");
    const claudeOther = join(configDir, "skills", "company-plan");
    symlinkDirectory(canonical, claudeOwned);
    mkdirSync(claudeForeign, {recursive: true});
    writeFileSync(join(claudeForeign, "SKILL.md"), "foreign\n");
    mkdirSync(claudeOther, {recursive: true});
    writeFileSync(join(claudeOther, "SKILL.md"), "company\n");
    writeFileSync(
        join(runtime, ".parax-owned.json"),
        '{"package":"parax-skills"}\n',
    );

    const packageRoot = join(sandbox, "package");
    const generated = join(packageRoot, ".agents", "skills", "parax-ship");
    const codexSkill = join(home, ".codex", "skills", "parax-ship");
    const codexForeign = join(home, ".codex", "skills", "parax-private");
    mkdirSync(packageRoot, {recursive: true});
    writeFileSync(join(packageRoot, "package.json"), '{"name":"parax-skills"}\n');
    symlinkDirectory(generated, codexSkill);
    mkdirSync(codexForeign, {recursive: true});
    writeFileSync(join(codexForeign, "SKILL.md"), "foreign\n");
    const codexRuntime = join(home, ".codex", "skills", "parax");
    mkdirSync(codexRuntime, {recursive: true});
    writeFileSync(join(codexRuntime, "sentinel"), "runtime\n");
    writeFileSync(
        join(codexRuntime, ".parax-owned.json"),
        '{"package":"parax-skills"}\n',
    );

    mkdirSync(stateRoot, {recursive: true});
    writeFileSync(join(stateRoot, "sentinel"), "state\n");

    mkdirSync(configDir, {recursive: true});
    writeFileSync(join(configDir, "settings.json"), JSON.stringify({
        theme: "dark",
        hooks: {
            PreToolUse: [
                {_parax_source: HOOK_SOURCE, matcher: "Write|Edit", hooks: []},
                {matcher: "Bash", hooks: [{type: "command", command: "/company/hook"}]},
            ],
            Stop: [{hooks: [{type: "command", command: "/company/stop"}]}],
        },
    }, null, 2) + "\n");

    return {
        runtime,
        claudeOwned,
        claudeForeign,
        claudeOther,
        codexRuntime,
        codexSkill,
        codexForeign,
        state: stateRoot,
        settings: join(configDir, "settings.json"),
    };
}

describe("parax-uninstall", () => {
    test("clean isolated HOME and state root report nothing to remove", () => {
        const result = run(["--force"]);
        expect(result.exitCode).toBe(0);
        expect(result.stdout).toContain("Nothing to remove");
    });

    test("localizes user-facing output without changing command flags", () => {
        const result = run(
            ["--force"],
            undefined,
            stateRoot,
            {PARAX_LANG: "zh-CN"},
        );
        expect(result.exitCode).toBe(0);
        expect(result.stdout).toContain("没有需要移除的内容");
    });

    test("without confirmation previews owned artifacts and removes nothing", () => {
        const paths = createLayout();
        const result = run([], "n\n");
        expect(result.exitCode).toBe(0);
        expect(result.stdout).toContain(paths.runtime);
        expect(result.stdout).toContain(paths.claudeOwned);
        expect(result.stdout).toContain("1 owned Claude settings hook entries");
        expect(result.stdout).toContain("Uninstall cancelled");
        for (const path of Object.values(paths)) {
            expect(existsSync(path)).toBe(true);
        }
    });

    test("--force removes only owned runtime, links, hooks, and state", () => {
        const paths = createLayout();
        const result = run(["--force"]);
        expect(result.exitCode, result.stderr).toBe(0);
        for (const path of [paths.runtime, paths.claudeOwned, paths.codexRuntime, paths.codexSkill, paths.state]) {
            expect(existsSync(path), `${path} survived`).toBe(false);
        }
        for (const path of [paths.claudeForeign, paths.claudeOther, paths.codexForeign]) {
            expect(existsSync(path), `${path} was foreign`).toBe(true);
        }
        const settings = JSON.parse(readFileSync(paths.settings, "utf8")) as {
            theme?: string;
            hooks?: Record<string, Array<{_parax_source?: string; matcher?: string}>>;
        };
        expect(settings.theme).toBe("dark");
        expect(settings.hooks?.PreToolUse?.some((entry) => entry.matcher === "Bash")).toBe(true);
        expect(settings.hooks?.Stop).toHaveLength(1);
        expect(Object.values(settings.hooks ?? {}).flat().some((entry) => entry._parax_source === HOOK_SOURCE))
            .toBe(false);

        const repeated = run(["--force"]);
        expect(repeated.exitCode,repeated.stderr).toBe(0);
        expect(repeated.stdout).toContain("Nothing to remove");
    });

    test("rejects a state root that contains HOME before deleting anything", () => {
        const paths = createLayout();
        const result = run(["--force"], undefined, sandbox);
        expect(result.exitCode).not.toBe(0);
        expect(result.stderr).toContain("unsafe PARAX_STATE_ROOT");
        for (const path of [paths.runtime, paths.claudeOwned, paths.state, paths.settings]) {
            expect(existsSync(path), `${path} was touched before state-root rejection`).toBe(true);
        }
    });

    test("--keep-state still removes runtime while preserving PARAX_STATE_ROOT data", () => {
        const paths = createLayout();
        const result = run(["--force", "--keep-state"]);
        expect(result.exitCode, result.stderr).toBe(0);
        expect(existsSync(paths.runtime)).toBe(false);
        expect(existsSync(paths.claudeOwned)).toBe(false);
        expect(readFileSync(join(paths.state, "sentinel"), "utf8")).toBe("state\n");
    });

    test("an unknown argument is rejected before anything is touched", () => {
        const paths = createLayout();
        const result = run(["--bogus"]);
        expect(result.exitCode).toBe(2);
        expect(result.stderr).toContain('unknown argument "--bogus"');
        expect(existsSync(paths.runtime)).toBe(true);
        expect(existsSync(paths.claudeOwned)).toBe(true);
    });

    test("--help prints the explicit npm CLI form and deletes nothing", () => {
        const paths = createLayout();
        const result = run(["--help"]);
        expect(result.exitCode).toBe(0);
        expect(result.stdout).toContain("Usage: parax uninstall");
        expect(result.stdout).toContain("--keep-state");
        expect(existsSync(paths.runtime)).toBe(true);
    });
});
