/**
 * @fileoverview 验证 Setup 宿主选择、可选能力和公共配置交互
 *
 * Tier: gate. Cost: free. Method: injected prompts and isolated CLI runs.
 */
import {afterAll, beforeAll, describe, expect, test} from "bun:test";
import {
    existsSync, mkdirSync, mkdtempSync, rmSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {chromium} from "playwright";
import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";
import {lifecycleEnvironment} from "./helpers/lifecycle-isolation.ts";

const ROOT = join(import.meta.dir, "..");
const SETUP = join(ROOT, "setup.ts");
const CLI = join(ROOT, "bin", "parax.ts");
const BROWSER_EXECUTABLE = process.env.PARAX_BROWSER_EXECUTABLE_PATH
    ?? Bun.which("google-chrome")
    ?? Bun.which("chromium")
    ?? Bun.which("chromium-browser")
    ?? chromium.executablePath();

type Result = {exitCode: number; stdout: string; stderr: string};
type SelectOptions = {
    message: string;
    options: Array<{value: string; label: string; hint?: string}>;
    initialValue?: string;
};
type MultiselectOptions = {
    message: string;
    options: Array<{value: string; label: string; hint?: string}>;
    initialValues?: string[];
    required?: boolean;
};
type ConfirmOptions = {message: string; initialValue?: boolean};
type TextOptions = {message: string; initialValue?: string; placeholder?: string};
type FakePromptApi = {
    select(options: SelectOptions): Promise<unknown>;
    multiselect(options: MultiselectOptions): Promise<unknown>;
    confirm(options: ConfirmOptions): Promise<unknown>;
    text(options: TextOptions): Promise<unknown>;
    note(message: string, title?: string): void;
    isCancel(value: unknown): boolean;
    cancel(message: string): void;
};

const BASE_PROMPT_API: FakePromptApi = {
    /**
     * 拒绝意外的单选提示
     */
    async select() {
        throw new Error("select prompt was not expected");
    },
    /**
     * 拒绝意外的多选提示
     */
    async multiselect() {
        throw new Error("multiselect prompt was not expected");
    },
    /**
     * 拒绝意外的确认提示
     */
    async confirm() {
        throw new Error("confirm prompt was not expected");
    },
    /**
     * 拒绝意外的文本提示
     */
    async text() {
        throw new Error("text prompt was not expected");
    },
    /**
     * 忽略测试提示说明
     */
    note() {},
    /**
     * 判断结果是否表示取消
     * @returns 始终为 false
     */
    isCancel: () => false,
    /**
     * 忽略取消消息
     */
    cancel: () => undefined,
};

let sandbox = UNINITIALIZED_DIR;
let inheritedHostHome = UNINITIALIZED_DIR;
let nonInteractiveResult: Result = {exitCode: -1, stdout: "", stderr: "not run"};
let inheritedHostResult: Result = {exitCode: -1, stdout: "", stderr: "not run"};
let removedSkillsFlagResult: Result = {exitCode: -1, stdout: "", stderr: "not run"};

/**
 * 在隔离环境中执行命令
 * @param command 命令及其参数
 * @param home 临时主目录
 * @param overrides 额外环境变量
 * @returns 命令结果
 */
function run(
    command: string[],
    home: string,
    overrides: Record<string, string> = {},
): Result {
    const child = Bun.spawnSync(command, {
        cwd: sandbox,
        env: {
            ...process.env,
            ...lifecycleEnvironment(sandbox, {
                HOME: home,
                CLAUDE_CONFIG_DIR: join(home, ".claude"),
                PARAX_STATE_ROOT: join(home, ".parax"),
                PARAX_BROWSER_EXECUTABLE_PATH: BROWSER_EXECUTABLE,
                ...overrides,
            }),
        },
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

beforeAll(() => {
    sandbox = mkdtempSync(join(tmpdir(), "parax-host-tui-"));
    const nonInteractiveHome = join(sandbox, "non-interactive-home");
    inheritedHostHome = join(sandbox, "inherited-host-home");
    const removedFlagHome = join(sandbox, "removed-flag-home");
    for (const home of [nonInteractiveHome, inheritedHostHome, removedFlagHome]) {
        mkdirSync(home, {recursive: true});
    }

    nonInteractiveResult = run([process.execPath, SETUP, "--quiet"], nonInteractiveHome);
    inheritedHostResult = run(
        [process.execPath, SETUP, "--quiet"],
        inheritedHostHome,
        {PARAX_HOST: "claude"},
    );
    removedSkillsFlagResult = run([
        process.execPath, SETUP, "--host", "claude", "--skills", "plan", "--quiet",
    ], removedFlagHome);
});

afterAll(() => {
    if (sandbox) {
        rmSync(sandbox, {recursive: true, force: true});
    }
});

describe("host-only setup prompt", () => {
    test("returns exactly the selected hosts from a registry-driven multiselect", async () => {
        const {promptForHosts} = await import("../lib/interactive-prompts.ts");
        const seen: MultiselectOptions[] = [];
        const api: FakePromptApi = {
            ...BASE_PROMPT_API,
            /**
             * 返回两个宿主选择
             * @param input 多选配置
             */
            async multiselect(input) {
                seen.push(input);
                return ["claude", "codex"];
            },
        };
        const hosts = [
            {name: "claude", label: "Claude Code", available: true},
            {name: "codex", label: "Codex", available: false},
        ];

        expect(await promptForHosts(hosts, ["claude"], api)).toEqual(["claude", "codex"]);
        expect(seen[0]?.options.map((option) => option.value)).toEqual(["claude", "codex"]);
        expect(seen[0]?.initialValues).toEqual(["claude"]);
        expect(seen[0]?.required).toBe(true);
        expect(seen[0]?.options.find((option) => option.value === "claude")?.hint).toBeTruthy();
        expect(seen[0]?.options.find((option) => option.value === "codex")?.hint).toBeTruthy();
    });

    test("cancellation returns without selecting or installing a host", async () => {
        const {promptForHosts} = await import("../lib/interactive-prompts.ts");
        const cancelled = Symbol("cancelled");
        let message = "";
        const api: FakePromptApi = {
            ...BASE_PROMPT_API,
            /**
             * 返回取消标记
             */
            async multiselect() {
                return cancelled;
            },
            /**
             * 识别取消标记
             * @param value 提示结果
             * @returns 是否为取消标记
             */
            isCancel: (value) => value === cancelled,
            /**
             * 记录取消消息
             * @param value 取消消息
             */
            cancel(value) {
                message = value;
            },
        };

        expect(await promptForHosts(
            [{name: "claude", label: "Claude Code", available: true}],
            ["claude"],
            api,
        )).toBeNull();
        expect(message).toBeTruthy();
    });
});

describe("production setup host behavior", () => {
    test("non-interactive setup without a host fails instead of silently choosing Claude", () => {
        expect(nonInteractiveResult.exitCode).not.toBe(0);
        expect(nonInteractiveResult.stderr).toContain("--host");
    });

    test("an inherited PARAX_HOST does not count as an explicit setup choice", () => {
        expect(inheritedHostResult.exitCode).not.toBe(0);
        expect(inheritedHostResult.stderr).toContain("--host");
        expect(existsSync(join(inheritedHostHome, ".parax", "runtime"))).toBe(false);
    });

    test("the discarded per-skill flag is rejected before creating a runtime", () => {
        expect(removedSkillsFlagResult.exitCode).not.toBe(0);
        expect(removedSkillsFlagResult.stderr).toContain("unknown argument '--skills'");
    });
});

describe("public config prompt", () => {
    test("offers user settings but omits routing_declined internal state", async () => {
        const {resolveInteractiveConfigSpecs} = await import("../bin/parax-config.ts");
        const specs = resolveInteractiveConfigSpecs({});
        expect(specs.map((spec) => spec.key)).toEqual([
            "explain_level",
            "tui_language",
            "artifact_scope_default",
            "branch_naming_default",
            "update_check",
            "auto_upgrade",
            "codex_reviews",
            "question_tuning",
            "cross_project_learnings",
            "workspace_root",
        ]);
        expect(specs.find((spec) => spec.key === "update_check")?.current).toBe("true");
        expect(specs.find((spec) => spec.key === "workspace_root")?.values).toBe("freeform");
    });

    test("includes every public setting in Custom Setup overrides", async () => {
        const {currentInteractiveConfigSpecs} = await import("../bin/parax-config.ts");
        const keys = currentInteractiveConfigSpecs().map(({key}) => key);
        expect(keys).toEqual([
            "explain_level",
            "tui_language",
            "artifact_scope_default",
            "branch_naming_default",
            "update_check",
            "auto_upgrade",
            "codex_reviews",
            "question_tuning",
            "cross_project_learnings",
            "workspace_root",
        ]);
        expect(keys).not.toContain("routing_declined");
        expect(keys).not.toContain("routing_declined_claude");
        expect(keys).not.toContain("routing_declined_codex");
    });

    test("returns a confirmed closed-value change", async () => {
        const {promptForConfigChanges} = await import("../lib/interactive-prompts.ts");
        const api: FakePromptApi = {
            ...BASE_PROMPT_API,
            /**
             * 选择更新检查配置
             */
            async multiselect() {
                return ["update_check"];
            },
            /**
             * 关闭更新检查
             */
            async select() {
                return "false";
            },
            /**
             * 确认配置变更
             */
            async confirm() {
                return true;
            },
        };

        const changes = await promptForConfigChanges([
            {
                key: "update_check",
                label: "Update checks",
                current: "true",
                defaultValue: "true",
                source: "default",
                values: ["true", "false"],
            },
        ], api);
        expect(changes).toEqual([{
            key: "update_check",
            label: "Update checks",
            action: "set",
            value: "false",
            previous: "true",
        }]);
    });

    test("accepts a freeform workspace path and treats cancellation as no change", async () => {
        const {promptForConfigChanges} = await import("../lib/interactive-prompts.ts");
        const pathApi: FakePromptApi = {
            ...BASE_PROMPT_API,
            /**
             * 选择工作区根目录配置
             */
            async multiselect() {
                return ["workspace_root"];
            },
            /**
             * 选择自定义配置值
             */
            async select() {
                return "custom";
            },
            /**
             * 返回自定义工作区路径
             */
            async text() {
                return "/srv/parax-workspaces";
            },
            /**
             * 确认配置变更
             */
            async confirm() {
                return true;
            },
        };
        const specs = [{
            key: "workspace_root",
            label: "Workspace root",
            current: "/old",
            defaultValue: "/old",
            source: "default" as const,
            values: "freeform" as const,
        }];
        expect(await promptForConfigChanges(specs, pathApi)).toEqual([{
            key: "workspace_root",
            label: "Workspace root",
            action: "set",
            value: "/srv/parax-workspaces",
            previous: "/old",
        }]);

        const cancelled = Symbol("cancelled");
        let message = "";
        const cancelApi: FakePromptApi = {
            ...BASE_PROMPT_API,
            /**
             * 返回取消标记
             */
            async multiselect() {
                return cancelled;
            },
            /**
             * 识别取消标记
             * @param value 提示结果
             * @returns 是否为取消标记
             */
            isCancel: (value) => value === cancelled,
            /**
             * 记录取消消息
             * @param value 取消消息
             */
            cancel(value) {
                message = value;
            },
        };
        expect(await promptForConfigChanges(specs, cancelApi)).toBeNull();
        expect(message).toBeTruthy();
    });
});

describe("public parax config command", () => {
    test("exposes defaults and normal get/set/list commands through the package CLI", () => {
        const home = join(sandbox, "config-home");
        mkdirSync(home, {recursive: true});

        const defaults = run([process.execPath, CLI, "config", "defaults"], home);
        expect(defaults.exitCode, defaults.stderr).toBe(0);
        const rows = JSON.parse(defaults.stdout) as Array<Record<string, string>>;
        expect(rows).toContainEqual({key: "update_check", value: "true"});

        expect(run([process.execPath, CLI, "config", "set", "update_check", "false"], home).exitCode).toBe(0);
        expect(run([process.execPath, CLI, "config", "get", "update_check"], home).stdout).toBe("false");
        expect(JSON.parse(run([process.execPath, CLI, "config", "list"], home).stdout))
            .toContainEqual({key: "update_check", value: "false", source: "set"});
    });

    test("reset removes an explicit value and restores the implicit default", () => {
        const home = join(sandbox, "config-reset-home");
        mkdirSync(home, {recursive: true});

        expect(run([process.execPath, CLI, "config", "set", "update_check", "false"], home).exitCode)
            .toBe(0);
        expect(run([process.execPath, CLI, "config", "reset", "update_check"], home).exitCode)
            .toBe(0);
        expect(run([process.execPath, CLI, "config", "get", "update_check"], home).stdout)
            .toBe("true");
        expect(run([process.execPath, CLI, "config", "is-set", "update_check"], home).stdout)
            .toBe("false");
    });

    test("a non-interactive bare config command explains the explicit alternatives", () => {
        const home = join(sandbox, "bare-config-home");
        mkdirSync(home, {recursive: true});
        const result = run([process.execPath, CLI, "config"], home);
        expect(result.exitCode).not.toBe(0);
        expect(result.stderr).toContain("config list|get|set|reset|defaults");
    });
});
