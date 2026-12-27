/**
 * @fileoverview 使用真实 Claude CLI 验证 Setup 生成的本地 skills-dir 插件
 */
import {afterAll, beforeAll, describe, expect, test} from "bun:test";
import {
    existsSync,
    lstatSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    readdirSync,
    readlinkSync,
    rmSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {dirname, join, resolve} from "node:path";

import {resolveBrowserExecutablePath} from "../lib/browser/browser-chromium.ts";
import {chromium} from "playwright";
import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";
import {lifecycleEnvironment, type LifecycleEnvironment} from "./helpers/lifecycle-isolation.ts";

const ROOT = join(import.meta.dir, "..");
const CLAUDE = Bun.which("claude");

type Result = {exitCode: number; stdout: string; stderr: string};
type PluginRow = {
    enabled?: boolean;
    id?: string;
    installPath?: string;
    scope?: string;
    version?: string;
};

let sandbox = UNINITIALIZED_DIR;
let home = "";
let configDir = "";
let pluginRoot = "";
let env: LifecycleEnvironment;
let setupResult: Result = {exitCode: -1, stdout: "", stderr: "setup did not run"};
let validateResult: Result = {exitCode: -1, stdout: "", stderr: "validation did not run"};
let detailsResult: Result = {exitCode: -1, stdout: "", stderr: "plugin details did not run"};
let listResult: Result = {exitCode: -1, stdout: "", stderr: "plugin list did not run"};
let disableResult: Result = {exitCode: -1, stdout: "", stderr: "plugin disable did not run"};
let disabledListResult: Result = {exitCode: -1, stdout: "", stderr: "disabled plugin list did not run"};
let repairResult: Result = {exitCode: -1, stdout: "", stderr: "repair did not run"};
let repairedListResult: Result = {exitCode: -1, stdout: "", stderr: "repaired plugin list did not run"};
let enableResult: Result = {exitCode: -1, stdout: "", stderr: "plugin enable did not run"};
let enabledListResult: Result = {exitCode: -1, stdout: "", stderr: "enabled plugin list did not run"};

/**
 * 在隔离环境中运行命令
 * @param command 命令及参数
 * @returns 子进程结果
 */
function run(command: string[]): Result {
    const child = Bun.spawnSync(command, {
        cwd: sandbox,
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

describe.skipIf(!CLAUDE)("Claude local skills-dir plugin", () => {
    beforeAll(() => {
        sandbox = mkdtempSync(join(tmpdir(), "parax-claude-plugin-"));
        home = join(sandbox, "home");
        configDir = join(home, ".claude");
        pluginRoot = join(configDir, "skills", "parax");
        mkdirSync(home, {recursive: true});
        env = lifecycleEnvironment(sandbox, {
            HOME: home,
            PARAX_BROWSER_EXECUTABLE_PATH: resolveBrowserExecutablePath() ?? chromium.executablePath(),
            CLAUDE_CONFIG_DIR: configDir,
            PARAX_STATE_ROOT: join(sandbox, "state"),
            CODEX_HOME: join(sandbox, "codex"),
        });

        setupResult = run([
            process.execPath,
            join(ROOT, "setup.ts"),
            "--host",
            "claude",
            "--quiet",
        ]);
        if (setupResult.exitCode !== 0) {
            return;
        }
        validateResult = run([CLAUDE!, "plugin", "validate", pluginRoot]);
        detailsResult = run([CLAUDE!, "plugin", "details", "parax@skills-dir"]);
        listResult = run([CLAUDE!, "plugin", "list", "--json"]);
        disableResult = run([
            CLAUDE!, "plugin", "disable", "parax@skills-dir", "--scope", "user",
        ]);
        disabledListResult = run([CLAUDE!, "plugin", "list", "--json"]);
        repairResult = run([
            process.execPath,
            join(ROOT, "setup.ts"),
            "--repair",
            "--quiet",
        ]);
        repairedListResult = run([CLAUDE!, "plugin", "list", "--json"]);
        enableResult = run([
            CLAUDE!, "plugin", "enable", "parax@skills-dir", "--scope", "user",
        ]);
        enabledListResult = run([CLAUDE!, "plugin", "list", "--json"]);
    }, 120_000);

    afterAll(() => {
        if (sandbox) {
            rmSync(sandbox, {recursive: true, force: true});
        }
    });

    test("Setup creates one valid enabled parax@skills-dir plugin", () => {
        expect(setupResult.exitCode, `${setupResult.stdout}\n${setupResult.stderr}`).toBe(0);
        expect(validateResult.exitCode, `${validateResult.stdout}\n${validateResult.stderr}`).toBe(0);
        expect(validateResult.stdout).toContain("Validation passed");
        expect(detailsResult.exitCode, `${detailsResult.stdout}\n${detailsResult.stderr}`).toBe(0);
        expect(detailsResult.stdout).toContain("Skills (29)");
        expect(detailsResult.stdout).toContain("Hooks (7)");
        expect(listResult.exitCode, `${listResult.stdout}\n${listResult.stderr}`).toBe(0);

        const rows = JSON.parse(listResult.stdout) as PluginRow[];
        expect(rows).toContainEqual({
            id: "parax@skills-dir",
            version: "1.0.0",
            scope: "user",
            enabled: true,
            installPath: pluginRoot,
        });
    });

    test("Claude owns enablement and Repair preserves the disabled state", () => {
        expect(disableResult.exitCode, `${disableResult.stdout}\n${disableResult.stderr}`).toBe(0);
        expect(disabledListResult.exitCode, disabledListResult.stderr).toBe(0);
        expect((JSON.parse(disabledListResult.stdout) as PluginRow[])[0]?.enabled).toBe(false);

        expect(repairResult.exitCode, `${repairResult.stdout}\n${repairResult.stderr}`).toBe(0);
        expect(repairedListResult.exitCode, repairedListResult.stderr).toBe(0);
        expect((JSON.parse(repairedListResult.stdout) as PluginRow[])[0]?.enabled).toBe(false);

        expect(enableResult.exitCode, `${enableResult.stdout}\n${enableResult.stderr}`).toBe(0);
        expect(enabledListResult.exitCode, enabledListResult.stderr).toBe(0);
        expect((JSON.parse(enabledListResult.stdout) as PluginRow[])[0]?.enabled).toBe(true);
    });

    test("the plugin exposes all internal Skill names without flat Claude registrations", () => {
        expect(lstatSync(pluginRoot).isSymbolicLink()).toBe(true);
        expect(resolve(dirname(pluginRoot), readlinkSync(pluginRoot)))
            .toBe(join(home, ".parax", "runtimes", "claude", "claude-plugin"));

        const skills = readdirSync(join(pluginRoot, "skills")).sort();
        expect(skills).toHaveLength(29);
        expect(skills).toContain("plan");
        expect(skills).toContain("review");
        expect(skills).toContain("implement");
        expect(skills).toContain("upgrade");
        for (const name of skills) {
            const prose = readFileSync(join(pluginRoot, "skills", name, "SKILL.md"), "utf8");
            expect(prose).toMatch(new RegExp(`^name:\\s*${name}$`, "m"));
        }
        for (const name of ["plan", "review", "implement", "autoplan"]) {
            expect(existsSync(join(configDir, "skills", `parax-${name}`))).toBe(false);
        }
    });

    test("the hook-free manifest uses one plugin-native hook set and no settings copy", () => {
        const manifest = JSON.parse(readFileSync(
            join(pluginRoot, ".claude-plugin", "plugin.json"),
            "utf8",
        )) as Record<string, unknown>;
        const pluginHooks = JSON.parse(readFileSync(
            join(pluginRoot, "hooks", "hooks.json"),
            "utf8",
        )) as {hooks?: Record<string, unknown[]>};
        const settings = JSON.parse(readFileSync(
            join(configDir, "settings.json"),
            "utf8",
        )) as {hooks?: Record<string, Array<{hooks?: Array<{command?: string}>}>>};

        expect(manifest).toEqual({
            name: "parax",
            description: "PRD-driven, gated, traceable agent workflows for Claude Code.",
            version: "1.0.0",
        });
        expect(Object.values(pluginHooks.hooks ?? {}).flat()).toHaveLength(7);
        const owned = Object.values(settings.hooks ?? {}).flat()
            .filter((entry) => entry.hooks?.some(hook => hook.command?.match(/\/(?:hosts\/claude\/hooks|hooks\/claude)\//)));
        expect(owned).toHaveLength(0);
    });
});
