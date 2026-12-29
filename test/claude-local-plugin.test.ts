/**
 * @fileoverview 使用真实 Claude CLI 验证 Setup 生成的本地 skills-dir 插件
 */
import {afterAll, beforeAll, describe, expect, test} from "bun:test";
import {
    existsSync,
    lstatSync,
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
let validation: string;
let details: string;
let installed: PluginRow;
let disabled: PluginRow;
let repaired: PluginRow;
let enabled: PluginRow;

/**
 * 在隔离环境中运行命令
 * @param command 命令及参数
 * @returns 子进程标准输出
 */
function run(command: string[]): string {
    const child = Bun.spawnSync(command, {
        cwd: sandbox,
        env,
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
    });
    const stdout = child.stdout.toString();
    expect(child.exitCode, `${command.join(" ")}\n${stdout}\n${child.stderr}`).toBe(0);
    return stdout;
}

/**
 * 按插件标识读取唯一的安装记录
 */
function pluginRow(): PluginRow {
    const rows = JSON.parse(run([CLAUDE!, "plugin", "list", "--json"])) as PluginRow[];
    const matches = rows.filter(row => row.id === "parax@skills-dir");
    expect(matches).toHaveLength(1);
    return matches[0]!;
}

describe.skipIf(!CLAUDE)("Claude local skills-dir plugin", () => {
    beforeAll(() => {
        sandbox = mkdtempSync(join(tmpdir(), "parax-claude-plugin-"));
        home = join(sandbox, "home");
        configDir = join(home, ".claude");
        pluginRoot = join(configDir, "skills", "parax");
        env = lifecycleEnvironment(sandbox, {
            HOME: home,
            PARAX_BROWSER_EXECUTABLE_PATH: resolveBrowserExecutablePath() ?? chromium.executablePath(),
            CLAUDE_CONFIG_DIR: configDir,
            PARAX_STATE_ROOT: join(sandbox, "state"),
            CODEX_HOME: join(sandbox, "codex"),
        });

        run([process.execPath, join(ROOT, "setup.ts"), "--host", "claude", "--quiet"]);
        validation = run([CLAUDE!, "plugin", "validate", pluginRoot]);
        details = run([CLAUDE!, "plugin", "details", "parax@skills-dir"]);
        installed = pluginRow();
        run([CLAUDE!, "plugin", "disable", "parax@skills-dir", "--scope", "user"]);
        disabled = pluginRow();
        run([process.execPath, join(ROOT, "setup.ts"), "--repair", "--quiet"]);
        repaired = pluginRow();
        run([CLAUDE!, "plugin", "enable", "parax@skills-dir", "--scope", "user"]);
        enabled = pluginRow();
    }, 120_000);

    afterAll(() => {
        if (sandbox !== UNINITIALIZED_DIR) {
            rmSync(sandbox, {recursive: true, force: true});
        }
    });

    test("Setup creates one valid enabled parax@skills-dir plugin", () => {
        expect(validation).toContain("Validation passed");
        expect(details).toContain("Skills (29)");
        expect(details).toContain("Hooks (7)");
        expect(installed).toEqual({
            id: "parax@skills-dir",
            version: "1.0.0",
            scope: "user",
            enabled: true,
            installPath: pluginRoot,
        });
    });

    test("Claude owns enablement and Repair preserves the disabled state", () => {
        expect(disabled.enabled).toBe(false);
        expect(repaired.enabled).toBe(false);
        expect(enabled.enabled).toBe(true);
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
            description: "Gated, traceable Claude Code workflows for direct requests and formal Plans.",
            version: "1.0.0",
        });
        expect(Object.values(pluginHooks.hooks ?? {}).flat()).toHaveLength(7);
        const owned = Object.values(settings.hooks ?? {}).flat()
            .filter((entry) => entry.hooks?.some(hook => hook.command?.match(/\/(?:hosts\/claude\/hooks|hooks\/claude)\//)));
        expect(owned).toHaveLength(0);
    });
});
